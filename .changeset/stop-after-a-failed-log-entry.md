---
"@buildanagent/sdk": patch
"@buildanagent/harness": patch
---

When calls run one after another, no further tool runs once an earlier call's result can't be saved, for example because the disk is full. The turn ends with the store's error.

This covers a step with a sequential tool, a step with a `confirm`, and calls that share a `resourceKey`. Before, the next tool still ran. The SDK now reports each result before it starts the next such call, so a slow store delays that call a little. Calls that already run side by side still finish. One case stays open: results are saved in the order of the calls. So while an earlier, slower call still runs, a call waits for its `resourceKey` but not for the results behind the slower one.

With receipts, the harness saves an input that your own `wrap` changed before the tool runs. If you stop the turn during that save, or the save fails, the tool now doesn't run. The call counts as not run, whatever `wrap` returns, and `afterToolCall` isn't called. Before, a stop still let the tool run, as the notes of the last release said, and a failed save was reported to `afterToolCall` as if the tool had run.

`createHarness()` takes a new optional function, `onLogError(error, { sessionId, entry })`. It hears of a `completion_check` entry that couldn't be written after a turn had ended. The turn stays `done`, as before, and an app that doesn't set the function hears nothing. Receipts keep `receipts.onError`, which now also hears when the log can't keep what a failed receipt needs for a later try. One receipt can therefore bring two failures.
