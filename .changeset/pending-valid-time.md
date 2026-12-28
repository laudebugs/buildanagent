---
"@buildanagent/agent-safety": patch
"@buildanagent/sdk": patch
---

`signPending()` now throws a `SafetyError`, code `invalid_pending`, when its `now` option returns no valid time. Before, it signed the request and then threw a plain `RangeError`.
