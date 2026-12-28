---
"@buildanagent/harness": minor
---

Decide a call again after a person allowed it under the SDK's `blockingApprovals()`, as a resumed turn already does. Right before the call runs, the whole pipeline looks at it once more, checks and leases included. A deny stops the call, and a question is covered by the person's answer. The `ask` of `pipeline.gate()` carries this as `recheck`, so a gate of your own that wraps it should return that field. A step with such a call runs its calls one at a time.
