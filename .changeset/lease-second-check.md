---
"@buildanagent/sdk": minor
"@buildanagent/harness": minor
---

Breaking Changes: the `confirm` of a gate's `allow` returns the new type `ConfirmDecision`, which is a `ConfirmAsk` or `{ decision: "deny", reason }`. Code that reads `policyVersion` from what a `confirm` returned, or types that value as `ConfirmAsk`, stops compiling. To migrate, check `decision` before you read `policyVersion`, and pass a deny on as you got it. A `confirm` that returns only asks needs no change.

Fixed: a signed lease is now checked again right before each call it covers. The harness decides every call of a step before the first one runs, so an earlier call could raise a price past a lease's cap and the covered call still ran. A lease that expired or was revoked in the meantime let the call run too.

The gate of `createPermissionPipeline()` decides the call a second time with the whole pipeline. If the lease no longer covers the call, the remaining rules and the mode decide. The lease then gets its count back, and a call never takes a second count. The log holds a `permission_decision` entry for each decision.

Changed, where leases are on: a step with a call that a lease covers runs its calls one at a time. `unitPrice` and `checkVerdicts` run twice for such a call, and so do your permission hooks and `webAccess` functions. Your `hostCallback` is called when nothing else settles the second decision, even though the lease settled the first.

New: a deny from `confirm` blocks the call. The model reads the reason, and no `hook_error` is sent.

If your own gate wraps the pipeline's gate, return its `confirm` with the allow. Without it, the call isn't checked again.

Fixed: a decision that can't be written to the session's log gives back what a lease counted for it, because the call doesn't run.

Changed: in a gate that `composeInterceptors()` joined, every `confirm` runs even when an earlier one has asked, and a refusal beats an ask. Until now, the first ask ended the check, so a later `confirm` was never called. A `confirm` that throws after an earlier ask denies the call.
