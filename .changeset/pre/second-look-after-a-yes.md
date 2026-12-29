---
"@buildanagent/harness": minor
---

Decide a call again after a person allowed it under the SDK's `blockingApprovals()`, as a resumed turn already does. Right before the call runs, the whole pipeline looks at it once more, checks and leases included. A deny stops the call, and a question is covered by the person's answer. A step with such a call runs its calls one at a time.

Each `ask` and `allow` of `pipeline.gate()` carries this as `recheck`. So the pipeline also looks again when an allow rule, the mode, the host callback, a lease or an earlier answer for the session allowed the call, and a gate of your own then asked. It judges the input that the person approved. If your own gate wraps this one, return its whole answer, for example with a spread.
