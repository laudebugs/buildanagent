---
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
"@buildanagent/agent-safety": minor
"@buildanagent/sdk": minor
---

Add signed receipts to the harness. With `createHarness({ receipts: { signer, store, secrets, onError } })`, each turn that may have changed something outside or had a call refused gets a signed record in a store of your own. So does each such call of your own code, and each command that a person was asked to let run again outside the sandbox. After a crash, the session's next turn writes the missing receipt.

When `store` refuses a receipt, the session's later turns pass the same one to it again. The harness waits up to `receipts.timeoutMs` for each answer of `store`, `secrets` and the signer, 5 seconds by default. If you purge a call while the store has yet to take its receipt, that receipt is deleted too, and `onError` gets the code `receipt_purged`. In a session with receipts, `purgeSession()` also notes in the log which calls it purged, so that no later receipt shows what was deleted.

**Update every process that opens a session before you turn receipts on.** The log gains four entry types, `receipts_switched`, `receipt_written`, `receipt_data` and `call_purged`, and older versions refuse a log that holds them with `session_corrupt`. Without the setting, the harness writes none of them.

**Update every program that checks receipts before the one that signs them.** `signReceipt()` now writes version 2, which can mark a text or picture of the goal with `writtenBy: "app"`, for a text that your app wrote and not a person. `verifyReceipt()` checks versions 1 and 2, and one from before this release answers `unsupported_version` for version 2.

`run.steer()` and `run.followUp()` take `{ inputOrigin: "operator" }`, which marks the text as your app's in the session log and in the receipt. Without it, the text counts as the user's.

`session_header` of a helper's session names the parent by its id in `parent.sessionId`.
