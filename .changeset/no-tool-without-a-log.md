---
"@buildanagent/harness": patch
---

No tool runs any more when the log can't save its call, for example because the disk is full.

A harness without a permission pipeline used to start the tool while the log was still being written. If that write failed, the turn ended with the store's error, but the tool had already run and the log didn't show it. The turn now waits for the log right before each tool runs, as it already did with a pipeline. If the write fails, the tool doesn't run and `runTurn()` throws the same error as before.

If the app stops a turn during that wait, the tool doesn't run either, and its result in the log says so. With a slow store, a tool now starts only once the store has saved the model's message.
