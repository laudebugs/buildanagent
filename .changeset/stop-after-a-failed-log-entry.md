---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
"@buildanagent/protocol": minor
"@buildanagent/cli": patch
---

Breaking Changes: two public types have a new value, so code that switches over every value needs a case for each.

- **`CodeCallResult` has the status `not_run`.** `invokeTool()`, and `resolve()` for a code call, return `{ status: "not_run", callId, reason, entryId }` when the call was allowed but its tool never started. The `reason` is `stopped` or `input_not_saved`. Before, the tool still ran after a stop, and a failed save came back as `done` or as a rejection.
- **The `not_run` failure of a tool call has the reason `person_asked`.** The model reads a new text for it, so `DEFAULTS_HASH` changes too.

**When calls run one after another, no further tool runs once an earlier call's result can't be saved**, for example because the disk is full. The turn ends with the store's error. This covers a step with a sequential tool, a step with a `confirm`, and calls that share a `resourceKey`. Before, the next tool still ran. The SDK now reports each result before it starts the next such call, so a slow store delays that call by one save. Calls that already run side by side still finish. One case stays open: results are saved in the order of the calls, so while an earlier, slower call still runs, a call waits for its `resourceKey` but not for the results behind the slower one.

**A question or a handoff now holds back the calls that wait behind it.** They don't run, and the model reads that it can make them again after the answer. Before, they ran without the answer, and before the question was in the log.

- In a step that runs one call at a time, every later call is held back, including a second question. In any other step, only the later calls with the same `resourceKey` are.
- An approval holds nothing back.

**An approval that comes before the answer now waits for it.** Before, an approved call ran although an earlier question or handoff of its step was still open. Now it runs once the question is answered or the handoff has ended, and its approval stays valid. The same holds for calls that are approved together when the first one then asks.

- If the person cancels the handoff, or `checkHandoff` finds that the step wasn't done, the approved call doesn't run. The model decides again.
- In the SDK, a paused result lists such requests in `heldApprovals`. Pass the same resolution again at the next `continueRun()`.
- In the harness, the log keeps the approval. `Approvals.pending()` lists the request with `held: true`, and the server doesn't ask its clients again.
- In the CLI, a chat that ends says that such a call is approved and when it runs.
- A paused context and the log's `turn_end` entry have `stepOneAtATime: true` when the step ran its calls one at a time.

**A stop before your own `wrap` starts the tool now keeps the tool from running**, in a turn and in `invokeTool()`. Once `wrap` has called the tool, the call counts as not run, whatever `wrap` returns, and `afterToolCall` isn't called. The same holds when receipts are on and an input that `wrap` changed can't be saved. Before, a stop still let the tool run. A failed save was reported to `afterToolCall` as if the tool had run. Three limits:

- If `wrap` never called the tool, it may have done the work itself. So when it throws at the stop, the outcome of a write is unknown, and `invokeTool()` returns `done`.
- Once `wrap` has called the tool, don't let it do the work another way after a stop, for example through another payment provider. The log would say that the call didn't run.
- After a failed save, the log can't take the "not run" result either, so the session's next turn or code call records the outcome as unknown.

**`createHarness()` takes a new optional function, `onLogError(error, { sessionId, entry })`.** It hears of a `completion_check` entry that couldn't be written after a turn had ended. The turn stays `done`, as before, and an app that doesn't set the function hears nothing. Receipts keep `receipts.onError`, which now also hears when the log can't keep what a failed receipt needs for a later try. One receipt can therefore bring two failures.
