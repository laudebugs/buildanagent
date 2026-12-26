---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
---

Fixed: a signed lease is now checked again right before each call it covers. The harness decides every call of a step before the first one runs, so an earlier call could raise a price past a lease's cap and the covered call still ran. A lease that expired or was revoked in the meantime let the call run too.

The gate of `createPermissionPipeline()` decides the call a second time with the whole pipeline. If the lease no longer covers the call, the remaining rules and the mode decide. The lease then gets its count back, and a call never takes a second count. The log holds a `permission_decision` entry for each decision.

Changed, where leases are on: a step with a call that a lease covers runs its calls one at a time. `unitPrice` and `checkVerdicts` run twice for such a call, and so do your hooks and `webAccess` functions.

New: the `confirm` of a gate's `allow` may return `{ decision: "deny", reason }`, which blocks the call. The model reads the reason, and no `hook_error` is sent. `ConfirmDecision` is the type of what `confirm` returns.
