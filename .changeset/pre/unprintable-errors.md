---
"@buildanagent/sdk": patch
---

A callback that throws a value with no text form, such as `Object.create(null)`, no longer makes the whole run reject. The run reports it as it reports any other failure. This covers `recheck`, `approvalCard`, `sleep`, observers, interceptors, a tool's `execute`, `repair` and `formatError`, a schema's validator, and `endRun()` of the OpenTelemetry observer.
