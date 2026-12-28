---
"@buildanagent/harness": minor
---

`compareClaims()` compares what an agent says it did with the session log, with plain code and no model. The app supplies the claims and a table that says which tool proves an action and where its target and amount are. The result holds the claims that match, the mismatches with their codes, the claims the log can't settle, and a list of every call with what became of it.

A claim is a mismatch when the log shows no call for it (`D1`), a call that was not done or whose outcome is unknown (`D2`), another amount (`D3`), an action the reply denies (`D4`), or a block by a rule, a check or a hook (`P1`). "All done" is reported as `D12` and is no mismatch. A claim that may be about another call ends as "can't tell", and so does one whose tool reports no outcome, or whose target the log names in other words. An app that can compare such targets gives a `sameTarget` function.

`readSessionLogs()` reads the session's log and the logs of its helpers, however deep. When a helper's log can't be read, a claim that nothing else proves stays unsettled. `claimsInEnglish()` finds a few plain English claims for apps that have none of their own. It misses most rewordings and every other language, and flags some true replies.
