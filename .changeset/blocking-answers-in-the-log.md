---
"@buildanagent/harness": minor
"@buildanagent/protocol": patch
"@buildanagent/sdk": minor
---

With `blockingApprovals()`, a session's log now holds each answer too, and not only the question. This holds for every session, also one without receipts. The answer is an `approval_resolved` entry, the one that `resolve()` writes, and it is written before the call can run. A receipt then shows who allowed or refused the call. If the log can't take the answer, the call doesn't run.

**What changes after a crash.** A call that was allowed before the crash no longer waits, because it may have run. The next turn reads that its outcome is unknown, or, if another call of the step still waits, the resume that answers that one does. Before, the request waited again, and a second yes could have run the call twice.

**What the denial lockout counts.** Refusals given to `blockingApprovals()` now count towards it. Only a person's answers count: one whose `by` starts with `classifier:` no longer adds a denial or starts the count over, wherever it was given.
