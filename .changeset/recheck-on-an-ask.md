---
"@buildanagent/sdk": minor
---

Let a gate's `ask` carry `recheck`. Under `blockingApprovals()`, the run calls it right before a call that a person allowed, with the request and the approved input, and it allows the call or denies it with a reason. It is the function that `continueRun({ recheck })` takes, so one can serve both. After a person's yes, every gate that `composeInterceptors()` joined looks again: one that asked through its `recheck`, and one that allowed through its `confirm`. An `ask` without a `recheck` behaves as before.
