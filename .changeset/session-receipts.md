---
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
"@buildanagent/agent-safety": minor
---

Add signed receipts to the harness. With `createHarness({ receipts: { signer, store, secrets, onError } })`, each turn that changed something outside or had a call refused gets a signed record in a store of your own. So does each such call of your own code, and each command that a person was asked to run again outside the sandbox. After a crash, the session's next turn writes the missing receipt.

**Update every process that opens a session before you turn receipts on.** The log gains two entry types, `receipts_switched` and `receipt_written`, and older versions refuse a log that holds them with `session_corrupt`. Without the setting, the harness writes neither.

The goal of a receipt can mark a text or picture with `writtenBy: "app"`, for a task that your app wrote and not a person. Receipts without the mark verify as before. Version 0.1.0-alpha.63 of `verifyReceipt()` calls a receipt with the mark `malformed`, so update the programs that check receipts too.

`session_header` of a helper's session names the parent by its id in `parent.sessionId`.
