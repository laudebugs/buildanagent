---
"@buildanagent/harness": patch
---

`Approvals.resolve()` is stricter: it throws `approval_refused` for an answer of the wrong kind, before it writes anything. An approval takes only a `decision`, a question only an `answer` and a handoff only a `report`. An answer that gives two of them is refused too, for code calls and sandbox escalations as well. A host that sent a text to an approval, or a decision to a question, now gets this error.

This fixes a quorum that could be met too early. With `quorumOf(2)`, a text answer to an approval counted as one of the two approvers, so one `allow` was enough to run the call. An answer of the wrong kind that an earlier release left in the log is ignored. A server's clients were never exposed, because the server checks their answers first.
