---
"@buildanagent/harness": patch
---

An answer that doesn't fit its request no longer counts towards a quorum. With `quorumOf(2)`, a text answer to an approval counted as one of the two approvers, so one `allow` was enough to run the call. `Approvals.resolve()` now throws `approval_refused` for such an answer before it writes anything. It also ignores one that an earlier release left in the log. A server's clients were never exposed, because the server checks their answers first.
