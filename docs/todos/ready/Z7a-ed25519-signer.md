# Z7a: Add an Ed25519 signer and a check-only half

| Field | Value |
| --- | --- |
| ID | `Z7a` |
| Status | `ready` |
| Plan | [Security and browser boundary §3](../../plans/security-and-browser-boundary.md#phase-3-live-say-do-truthfulness-and-tamper-evident-receipts) |
| Depends on | Z1 |
| ADRs | [0065](../../decisions/0065-sandboxed-check-verifiers-and-adaptive-offense-taste-loops.md) |
| Branch | `todo/Z7a-ed25519-signer` |
| PR title | `feat(agent-safety): add an Ed25519 signer and a check-only verifier` |
| Size | M (200-400) |
| PR | — |

**Dependency note:** `Z1` added `hasKey()` to the signer and the leases that will use this one.

## Goal

Let a program check a signature without being able to make one. Today's keys are shared secrets, so whoever can check a lease can also forge one. An Ed25519 key has a private half that signs and a public half that only checks. Leases can use it at once, and receipts (`Z7b1`) need it.

## Context

- `packages/agent-safety/src/signer.ts`: `ApprovalSigner`, with `sign()`, `verify()` and an optional `hasKey()`.
- `packages/agent-safety/src/key-store.ts`: `KeyRing` holds raw bytes. In our test Node 22.18.0 and Cloudflare's runtime refused a raw 32-byte Ed25519 private key and accepted PKCS#8.
- `packages/agent-safety/src/pending.ts`: a paused request holds a keyed code of the app's data. Under Ed25519 anyone with the public key could test guesses of a customer id against it.
- [Cloudflare Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/): lists Ed25519.

**What the owner decided on 2026-12-26:**

- Ed25519 signs receipts and leases only. Approvals keep today's keys.
- Signing an approval request with an Ed25519 key is an error in code.
- The check-only half is its own type without a sign function.

## Scope

**In scope:**

- Add a signer over Web Crypto that signs with one private key and checks with several public keys, found by key id.
- Add the check-only half, built from public keys alone.
- Add a key ring type for these keys: PKCS#8 for private keys, raw bytes for public ones.
- Mark a signer with its algorithm, so code can tell the two apart.
- Accept both halves for leases. Refuse the new signer in `signPending()`, which signs every pause, and in `signPlan()`, which signs a plan's approval.

**Out of scope** (name the todo that covers it):

- Receipts (`Z7b1`, `Z7b2`).
- Changing the keys of approvals, clarifications, handoffs or plans.
- Storing private keys. The app does that, as with today's keys.

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/ed25519-signer.ts` | (new) Signer, check-only half and key ring type |
| `packages/agent-safety/src/signer.ts` and `packages/sdk/src/vendor/agent-safety/signer.ts` | The algorithm mark, which an app's own signer may leave out |
| `packages/agent-safety/src/pending.ts` and `packages/sdk/src/vendor/agent-safety/pending.ts` | `signPending()` refuses the new signer |
| `packages/agent-safety/src/plan-approval.ts` | `signPlan()` refuses it too |
| `packages/agent-safety/src/lease.ts`, `packages/harness/src/permissions/types.ts` | Accept a check-only verifier |
| `packages/agent-safety/test/ed25519-signer.test.ts`, `test/workerd/` | (new) Tests in Node and in workerd |

## Steps

- [ ] Write the signer and its tests in both runtimes.
- [ ] Verify a lease with the check-only half, through the pipeline.
- [ ] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A signature checked with the matching public key | Accepted |
| One changed byte, or another key's signature | Refused |
| A signature by a key that was replaced but is still in the ring | Accepted, and new signatures use the new key |
| A key id that isn't in the ring | `unknown_key`, as for leases today |
| The check-only half is asked to sign | Impossible by type |
| A private key as 32 raw bytes | An error that names PKCS#8 and holds no key |
| An approval request with the new signer | `signPending()` throws |
| A plan approval with the new signer | `signPlan()` throws |
| An app's own signer without an algorithm mark | Accepted for approvals, as today |

## Acceptance criteria

- [ ] The same tests pass in Node and in workerd.
- [ ] The file uses Web Crypto and no Node-only global.
- [ ] A pipeline that holds only public keys approves a lease signed elsewhere.
- [ ] No error or log text holds a key.

## Tests

At least 12 cases, run in Node and in workerd, and one pipeline test.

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

- `packages/agent-safety/README.md` and `packages/harness/README.md`: which signer for what. `llms.txt` (`--write`).
- `docs/plans/security-and-browser-boundary.md` (status note when done).

## Risks and open questions

No question for the owner is open.

**Proposed defaults, which the owner has not decided:**

- A signer carries an optional mark that names its algorithm. `signPending()` and `signPlan()` refuse the Ed25519 mark and accept a signer without one, so an app's own signers keep working.

Names that neither a question nor a source above covers are proposals.

An app's own signer that uses a public-key algorithm and carries no mark would still pass. The docs say that approvals need a secret key.

## Definition of done

- [ ] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7a`)
- [ ] Follows the applicable guidelines
- [ ] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [ ] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7a`) in the last work commit and added an **Implementation Record**
- [ ] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [ ] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
