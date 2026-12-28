---
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
---

Add signed receipts to `@buildanagent/agent-safety`: a record of what an agent did in one turn and why, which anyone with the public key can check without the session log.

`signReceipt()` takes seven steps, `goal`, `policy`, `evidence`, `check`, `approval`, `effect` and `reply`, and signs them with an `ed25519Signer()`. Each step holds the hash of the step before it, and the receipt holds the last step's. A step that didn't happen says `none`, one whose record a crash took says `lost`, and a tool that didn't say what it did leaves `not_reported`. A step can also say how long an approval holds, that an earlier answer covered the call, or that the tool returned an error. `verifyReceipt()` names what is wrong, such as a changed step, a forged signature or an unknown key.

Each receipt also names the one before it in its session by `receiptHash()`. `verifyReceiptSeries()` lists every problem in a session's receipts, and with the newest hash it can tell when the last one is missing.

The harness doesn't write receipts yet. `SafetyErrorCode`, which the SDK exports too, gains `invalid_receipt`.
