---
"@buildanagent/harness": patch
---

No tool runs any more when the log can't save its call, for example because the disk is full.

A harness without a permission pipeline used to start the tool while the log was still being written. If that write failed, the turn ended with the store's error, but the tool had already run and the log didn't show it. The turn now waits for the log before each tool runs, as it already did with a pipeline. That includes an input that a hook changed, which a harness with receipts saves. If the write fails, the tool doesn't run and `runTurn()` throws the same error as before.

With a slow store, a tool now starts only once the store has saved the model's message.

If the app stops a turn during that wait, the tool doesn't run either, and its result in the log says so. A gate's `confirm` runs after the wait, so it isn't asked about a call that can't be saved. One case stays open: with receipts, an input that your own `wrap` changes is saved inside the call, so stopping the turn at that moment doesn't stop the tool.

The turn now also stops, with that error, when `newId` or another step of writing the log throws while an event is being logged. Before, the turn went on and the log lacked the entry.

A later write is also no longer skipped because it got the id of a call that the log lacked. The notes for `unique_call_ids_v1` named that gap. A write with an unknown outcome still needs a business key.
