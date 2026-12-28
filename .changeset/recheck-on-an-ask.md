---
"@buildanagent/sdk": minor
---

Let a gate's `ask` or `allow` carry `recheck`. Under `blockingApprovals()`, the run calls it right before a call that a person allowed, with the request and the approved input, and it allows the call or denies it with a reason. It is the function that `continueRun({ recheck })` takes, so one can serve both. The `recheck` of an `allow` is for a call that another gate asked about, and runs only after the person's yes. Every gate that `composeInterceptors()` joined then looks again through its `recheck`, or through its `confirm` when its `allow` has no `recheck`. A gate on its own that gives no `recheck` behaves as before. In a joined gate, an allow's `confirm` is now called again after the person's yes.
