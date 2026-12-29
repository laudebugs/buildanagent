---
"@buildanagent/sdk": patch
"@buildanagent/harness": patch
---

When calls run one after another, no further tool runs once an earlier call's result can't be saved, for example because the disk is full. The turn ends with the store's error.

This covers a step with a sequential tool, a step with a `confirm`, and calls that share a `resourceKey`. Before, the next tool still ran. The SDK now reports each result before it starts the next such call, so a slow store delays that call by one save. Calls that already run side by side still finish. One case stays open: results are saved in the order of the calls. So while an earlier, slower call still runs, a call waits for its `resourceKey` but not for the results behind the slower one.

If you stop a turn before your own `wrap` starts the tool, the tool now doesn't run. The call counts as not run, whatever `wrap` returns, and `afterToolCall` isn't called. The same holds when receipts are on and an input that `wrap` changed can't be saved. Before, a stop still let the tool run, as the notes of the last release said for receipts, and a failed save was reported to `afterToolCall` as if the tool had run. Three limits:

- Don't let `wrap` do the work another way after a stop, for example through another payment provider. The log would say that the call didn't run.
- After a failed save, the log can't take the "not run" result either, so the session's next turn records the outcome as unknown.
- `invokeTool()` doesn't follow this rule yet.

In a step that runs one call at a time, a call that asks the user something or hands over to a person now holds back the calls after it. They don't run, and the model reads that it can make them again after the answer. Before, they ran without the answer, and before the question was in the log. Three things to know:

- The held-back calls get a `not_run` failure with the new reason `person_asked`. If your code switches over every reason, add this one. The new text also changes `DEFAULTS_HASH`.
- Two questions in such a step are now asked one after the other, because the second call waits too.
- Approvals hold nothing back. A call that was already approved and is then held back needs a new approval.

`createHarness()` takes a new optional function, `onLogError(error, { sessionId, entry })`. It hears of a `completion_check` entry that couldn't be written after a turn had ended. The turn stays `done`, as before, and an app that doesn't set the function hears nothing. Receipts keep `receipts.onError`, which now also hears when the log can't keep what a failed receipt needs for a later try. One receipt can therefore bring two failures.
