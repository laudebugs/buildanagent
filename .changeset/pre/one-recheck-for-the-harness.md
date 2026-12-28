---
"@buildanagent/harness": minor
---

New: `createHarness({ recheck })` takes your app's own second look at a call that a person allowed. It works for a turn that ends to wait for the answer and continues later, also after a restart, when the `recheck` that your gate returned is gone. The harness asks it after the pipeline, and `{ deny: reason }` stops the call.

If a gate in `interceptors` gives a `recheck` and this function isn't set, a turn that would end to ask a person about that call now rejects with an `SdkError`, code `invalid_hook_result`. Nobody is asked, and the call doesn't run. With `blockingApprovals()`, the gate's own `recheck` keeps working, and when both exist, either can stop the call.
