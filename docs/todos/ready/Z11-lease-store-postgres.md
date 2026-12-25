# Z11: Add a lease store on Postgres

| Field | Value |
| --- | --- |
| ID | `Z11` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-1-core-permission-lease-card-hygiene-and-semantic-verifier-upgrades) |
| Depends on | Z1 |
| ADRs | [0033](../../decisions/0033-three-deployment-targets.md), [0063](../../decisions/0063-buildanagent-shared-security-boundary-and-tier3-opt-in.md) |
| Branch | `todo/Z11-lease-store-postgres` |
| PR title | `feat(harness): add a lease store on Postgres` |
| Size | M |
| PR | — |

## Goal

Add `postgresLeaseStore()`, a `LeaseStore` that keeps each lease's counted calls and its revocation in two Postgres tables. `Z1` ships only a store on a local disk, so a host on Postgres has nowhere to keep a daily limit or a revocation that every instance sees.

## Context

- `packages/harness/src/permissions/types.ts` (from `Z1`): the `LeaseStore` interface and what each method promises.
- `packages/harness/src/testing/lease-store-conformance.ts` (from `Z1`): the suite this store must pass.
- `packages/harness/src/vercel/`: our Postgres session store and lock, and the client type they accept.
- `packages/agent-safety/src/stores/postgres.ts`: the same single-statement pattern for effect records.
- [ADR 0033](../../decisions/0033-three-deployment-targets.md): every implementation of a portable seam passes one conformance suite.

## Scope

**In scope:**

- Implement `postgresLeaseStore()` and export it from `@buildanagent/harness/vercel`.
- Run `runLeaseStoreConformance()` against it with `reopen()`, so a second client of the same data is tested.

**Out of scope** (name the todo that covers it):

- Changes to the `LeaseStore` interface or the lease rules (`Z1`).
- Revoking leases automatically (`Z8`).

## Target files

| File | Change |
| --- | --- |
| `packages/harness/src/vercel/postgres-lease-store.ts` | (new) `postgresLeaseStore()` |
| `packages/harness/src/vercel/index.ts` | Export it and its schema |
| `packages/harness/test/vercel/postgres-lease-store.test.ts` | (new) Conformance and the edge cases |
| `packages/harness/README.md` and `llms.txt` | Name the store in the lease section |

## Steps

- [ ] Add the statements that create the two tables to the schema the host runs once.
- [ ] Count an operation in one statement that inserts the operation's `callKey` if it is new and raises the day's count only while it is below the limit. If the limit stops it, neither change may stay.
- [ ] Keep, for each counted call, the `decisionId` of every operation that counted it. `undoReservation()` removes one id, and the call stops counting when none is left, in one atomic step.
- [ ] Keep counts for each lease id and `expiresAt`. Delete an ended lease's counts and insert its ended mark in one transaction, and make the counting statement check for the mark.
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
| A failed query | The call rejects, so the pipeline ignores the lease and the other rules and the mode decide |

## Acceptance criteria

- [ ] The conformance suite passes with no case skipped.
- [ ] `reserveOperation()` never reads a count and then writes it in a separate step.
- [ ] The portable `@buildanagent/harness/permissions` entry does not import this store.

## Tests

Run the suite on the Postgres that `packages/harness/test/vercel/` already uses. The tests make no network call. Cover every row of the edge-case table, and confirm that the concurrency test fails when the atomic condition is removed.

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

- The owner decides whether the lease tables join the existing Postgres schema or have a schema constant of their own. Joining it means one migration; a separate one leaves hosts without leases unchanged.
- A read replica can lag behind a revocation, so the README must tell the host to pass a client of the primary.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z11`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z11`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
