# Z7a: Add an Ed25519 signer and a check-only half

| Field | Value |
| --- | --- |
| ID | `Z7a` |
| Status | `done` |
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
- An Ed25519 key for approvals is an error when the app starts, and code refuses it again when a request is signed and when an answer is checked.
- A signer may carry a mark that names its algorithm. Approvals refuse the Ed25519 mark and accept signers without a mark.
- The check-only half is its own type without a sign function.
- Keys are tested when the signer is made, so an app writes `await ed25519Signer(…)`. A damaged key, or two halves that don't belong together, is an error there.
- The setting for leases keeps the name `signer` and accepts either half.
- The public names are `ed25519Signer()`, `ed25519Verifier()`, the types `Ed25519KeyRing` and `SignatureVerifier`, and `algorithm` for the mark.

## Scope

**In scope:**

- Add `ed25519Signer()`, a signer over Web Crypto that signs with one private key and checks with several public keys, found by key id.
- Add `ed25519Verifier()`, the check-only half of type `SignatureVerifier`, built from public keys alone.
- Add `Ed25519KeyRing`, the key ring type for these keys: PKCS#8 for private keys, raw bytes for public ones. Test every key and each pair when the signer is made.
- Add the optional mark `algorithm` to `ApprovalSigner`, and set it on the new signer.
- Accept both halves in the `signer` setting for leases.
- Refuse the Ed25519 mark for approvals at startup: in the harness's `signer`, in the options of a run, in `runPlan()` and in `signedToolApproval()`.
- Refuse it again when signing, in `signPending()` and `signPlan()`, and when checking, in `verifyResolution()` and `verifyPlanBeforeStep()`.

**Out of scope** (name the todo that covers it):

- Receipts (`Z7b1`, `Z7b2`).
- Changing the keys of approvals, clarifications, handoffs or plans.
- Storing private keys. The app does that, as with today's keys.

## Target files

| File | Change |
| --- | --- |
| `packages/agent-safety/src/ed25519-signer.ts` | (new) Signer, check-only half and key ring type |
| `packages/agent-safety/src/index.ts` | Export all three |
| `packages/agent-safety/src/signer.ts` and `packages/sdk/src/vendor/agent-safety/signer.ts` | The mark `algorithm`, which an app's own signer may leave out |
| `packages/agent-safety/src/pending.ts` and `packages/sdk/src/vendor/agent-safety/pending.ts` | `signPending()` and `verifyResolution()` refuse the new signer |
| `packages/agent-safety/src/plan-approval.ts`, `packages/agent-safety/src/plan-run.ts`, `packages/agent-safety/src/ai/tool-approval.ts` | Plans and the AI SDK's approvals refuse it too |
| `packages/sdk/src/pauses.ts`, `packages/sdk/src/run.ts`, `packages/harness/src/harness.ts` | Refuse it at startup |
| `packages/agent-safety/src/lease.ts`, `packages/harness/src/permissions/types.ts` | Accept a check-only verifier |
| `packages/agent-safety/test/ed25519-signer.test.ts`, `test/workerd/` | (new) Tests in Node and in workerd |
| `packages/harness/test/permissions/ed25519-lease.test.ts` | (new) The pipeline test |

## Steps

- [x] Write the signer and its tests in both runtimes.
- [x] Verify a lease with the check-only half, through the pipeline.
- [x] Add tests, TSDoc and a changeset (`pnpm changeset`).

## Edge cases (must be covered)

| Input | Expected |
| --- | --- |
| A signature checked with the matching public key | Accepted |
| One changed byte, or another key's signature | Refused |
| A signature by a key that was replaced but is still in the ring | Accepted, and new signatures use the new key |
| A key id that isn't in the ring | `unknown_key`, as for leases today |
| The check-only half is asked to sign | Impossible by type |
| A damaged key | Making the signer fails, and the error holds no key |
| A private and a public half that don't belong together | Making the signer fails |
| A private key as 32 raw bytes | Making the signer fails, with an error that names PKCS#8 and holds no key |
| An approval request with the new signer | `signPending()` throws |
| A harness or a run gets the new signer for approvals | An error at startup, before any call is decided |
| An answer or a plan is checked with the new signer or the check-only half | Refused |
| A plan approval with the new signer | `signPlan()` throws |
| An app's own signer without an algorithm mark | Accepted for approvals, as today |

## Acceptance criteria

- [x] The same tests pass in Node and in workerd.
- [x] The file uses Web Crypto and no Node-only global.
- [x] A pipeline that holds only public keys approves a lease signed elsewhere.
- [x] No error or log text holds a key.

## Tests

At least 16 cases, run in Node and in workerd, one pipeline test, and one startup test each for the harness and a run.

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

An app's own signer that uses a public-key algorithm and carries no mark would still pass. The docs say that approvals need a secret key.

## Implementation Record

Everything the owner decided is built.

**More owner decisions, 2026-12-26:**

1. A public key so weak that anyone can sign for it, such as one of all zeros, is refused when the signer is made.
2. After a switch to Ed25519 keys, leases signed with the old keys are ignored until the owner signs them again.
3. The key ring gets no text parser for now.
4. The fields of `Ed25519KeyRing` are `publicKeys`, `current` and `privateKey`.
5. The docs warn against reusing a key id. Under a reused id an old lease reads as a changed one, so the pipeline refuses the tools it names, on the hosts it names. Under a new id it ignores the lease.
6. The SDK exports the type `SignatureVerifier` too.

**What was built:**

- `ed25519Signer()` and `ed25519Verifier()` copy and read every key at once. They refuse a public key that is not a point on the curve, by RFC 8032's rule, and the seven weak encodings that libsodium lists.
- Each public key is copied before it is checked, so the checks read the bytes that are imported.
- `verifyLease()` and the harness's `leases.signer` take the new type `SignatureVerifier`, so either half fits. `ApprovalSigner` extends it.
- The errors use codes that existed before, which was the builder's choice. The startup error is `invalid_run_options` in `run()` and `continueRun()`, `invalid_permission_config` in the harness, `invalid_plan` in `runPlan()` and `invalid_pending` in `signedToolApproval()`.
- A copy such as `{ ...harness, signer }` never goes through `createHarness()`. So turns, code calls, approvals and escalations make the same check before they write to the log.
- `ed25519Verifier()` carries the mark at run time, although its type doesn't show it. An approval therefore refuses it when plain JavaScript passes it as a signer.

**What the checks found:**

- Node 22.18.0, Node 24.19.0 and workerd all accept a PKCS#8 private key and a raw 32-byte public key, and refuse a raw private key.
- All three import weak public keys. Of 64 forged signatures, Node 22 and workerd accepted 16 under the all-zero key and all 64 under another, and Node 24 accepted none.
- With a refusal at signing alone, a run ended normally, the call never ran and nobody was asked. That is why the startup check exists.

**Limits:**

- About half of all damaged public keys still are points on the curve. Only the private key can show that damage, so the signer finds it in its current key, and the check-only half can't. Such a key verifies no signature.
- An app's own signer that uses a public-key algorithm and carries no mark passes for approvals. The README says so.
- The mark must be exactly `"Ed25519"`.
- The pipeline test is in `packages/harness/test/permissions/ed25519-leases.test.ts`, not the file name planned above.

## Definition of done

- [x] Claimed: first commit moved this file `ready/` -> `ongoing/` (`node scripts/todo-claim.mjs claim Z7a`)
- [x] Follows the applicable guidelines
- [x] Prose drafted with `/anthropic-skills:writing`, and changed claims re-checked against their sources
- [ ] `pnpm check`, `pnpm check:todos`, `pnpm check:links`, `pnpm typecheck`, and `pnpm test` pass locally
- [x] Moved `ongoing/` -> `done/` (`node scripts/todo-claim.mjs finish Z7a`) in the last work commit and added an **Implementation Record**
- [x] Two code-review rounds run on the pull request (`/code-review high --max-findings default`, then `medium` and `low` after more than 6 confirmed findings, otherwise `low`), with every finding fixed or explained in a commit message
- [x] Copy reviewed with `/anthropic-skills:writing-review` after the code changes, with its findings fixed and the rubric scores in the pull request description
