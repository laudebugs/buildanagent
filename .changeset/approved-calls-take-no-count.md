---
"@buildanagent/harness": patch
---

Changed: a call that a person was asked about no longer uses up a lease's `maxDailyOps`. The limit is for calls that a lease approves without a person. When a lease had counted a call and a gate of your own then asked about it, the lease now gets its count back at once, whether the person says yes or no. A call that a person approved takes no count when a resumed turn, or a resumed call of your own code, decides it again. If your answer's `by` starts with `classifier:`, no person approved the call, so the lease counts it.
