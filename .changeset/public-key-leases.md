---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
---

Add Ed25519 keys for signed leases, so a program can check a lease without being able to sign one.

`ed25519Signer()` signs with one private key and checks with several public ones. `ed25519Verifier()` holds public keys alone and has no `sign()`. Pass either as the `signer` of `verifyLease()` or of the harness's `leases` setting, whose type is now the new `SignatureVerifier`. The SDK exports that type too. Private keys are in PKCS#8 form and public keys are 32 raw bytes. Both functions read every key at once and reject with `invalid_key_ring` for a weak key or for a public key that is not a point on the curve. `ed25519Signer()` also rejects a private key that belongs to another public key.

Approvals keep their secret keys. `ApprovalSigner` gains an optional `algorithm`, and approvals refuse a signer marked `"Ed25519"`:

- `run()` and `continueRun()` throw `invalid_run_options`, and `createHarness()` throws `invalid_permission_config`. A turn or an approval on a copied harness throws it too.
- `signedToolApproval()` and `signPending()` throw `invalid_pending`, and `runPlan()` and `signPlan()` throw `invalid_plan`.
- `verifyResolution()` returns `signature_invalid`, and `verifyPlanBeforeStep()` returns `tampered`.

A signer without an `algorithm` works as before. If you move leases to Ed25519 keys, sign the older ones again: the pipeline ignores a lease that names a key id it doesn't hold. Give the Ed25519 key an id that your old keys never used. Under a reused id, an old lease reads as a changed one, and the pipeline refuses the tools it names, on the hosts it names.
